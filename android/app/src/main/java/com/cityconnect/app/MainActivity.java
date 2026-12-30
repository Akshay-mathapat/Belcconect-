package com.cityconnect.app;

import com.getcapacitor.BridgeActivity;
import com.google.firebase.messaging.FirebaseMessaging;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.content.Intent;
import android.view.WindowManager;
import android.Manifest;
import android.content.pm.PackageManager;
import android.util.Log;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

public class MainActivity extends BridgeActivity {

    @Override
    protected void load() {
        try {
            String jsonStr = null;
            try (java.io.InputStream is = getAssets().open("capacitor.config.json")) {
                int size = is.available();
                byte[] buffer = new byte[size];
                is.read(buffer);
                jsonStr = new String(buffer, java.nio.charset.StandardCharsets.UTF_8);
            }
            if (jsonStr != null) {
                org.json.JSONObject configJson = new org.json.JSONObject(jsonStr);
                org.json.JSONObject serverObj = configJson.optJSONObject("server");
                if (serverObj == null) {
                    serverObj = new org.json.JSONObject();
                    configJson.put("server", serverObj);
                }
                String currentUrl = serverObj.optString("url", "").trim();
                if (currentUrl.isEmpty() || currentUrl.contains("localhost") || currentUrl.contains("belconnect.vercel.app")) {
                    String targetUrl = "https://belcconect.vercel.app";
                    try {
                        int resId = getResources().getIdentifier("server_url", "string", getPackageName());
                        if (resId != 0) {
                            String resUrl = getString(resId);
                            if (resUrl != null && !resUrl.trim().isEmpty() && !resUrl.contains("belconnect.vercel.app")) {
                                targetUrl = resUrl.trim();
                            }
                        }
                    } catch (Exception ignored) {}

                    SharedPreferences prefs = getSharedPreferences("belconnect_app_config", Context.MODE_PRIVATE);
                    String configuredUrl = prefs.getString("server_url", targetUrl);
                    if (configuredUrl == null || configuredUrl.contains("localhost") || configuredUrl.contains("belconnect.vercel.app")) {
                        configuredUrl = targetUrl;
                        prefs.edit().putString("server_url", configuredUrl).apply();
                    }

                    serverObj.put("url", configuredUrl);
                    serverObj.put("cleartext", configuredUrl.startsWith("http://"));
                    Log.i("MainActivity", "[BOOT] Loaded dynamic live server URL: " + configuredUrl);

                    this.config = new com.getcapacitor.CapConfig(getAssets(), configJson);
                }
            }
        } catch (Exception e) {
            Log.w("MainActivity", "[BOOT] Error loading dynamic Capacitor config: " + e.getMessage());
        }

        super.load();
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ProviderLocationPlugin.class);
        registerPlugin(BelConnectCallPlugin.class);

        super.onCreate(savedInstanceState);

        /*
         * TEMPORARY FCM DIAGNOSTIC
         *
         * This directly asks Firebase Messaging for this Android
         * installation's FCM registration token.
         *
         * IMPORTANT:
         * We intentionally DO NOT print the actual token to Logcat.
         */
        Log.i("FCM_TEST", "FCM_TOKEN_TEST: Starting token request...");

        FirebaseMessaging.getInstance()
                .getToken()
                .addOnCompleteListener(task -> {

                    if (!task.isSuccessful()) {
                        Log.e(
                                "FCM_TEST",
                                "FCM_TOKEN_TEST: FAILED",
                                task.getException()
                        );
                        return;
                    }

                    String token = task.getResult();

                    if (token != null && !token.isEmpty()) {
                        Log.i(
                                "FCM_TEST",
                                "FCM_TOKEN_TEST: SUCCESS"
                        );
                    } else {
                        Log.e(
                                "FCM_TEST",
                                "FCM_TOKEN_TEST: FAILED - token was empty"
                        );
                    }
                });

        // Allow activity to show over lockscreen and turn screen on
        // for incoming calls.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON |
                            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            );
        }

        // Initialize Call Notification Channel.
        BelConnectCallPlugin.createNotificationChannel(this);

        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
            }
        } catch (Exception e) {
            Log.w("MainActivity", "Could not set media playback gesture setting: " + e.getMessage());
        }

        // Request all required runtime permissions in a single batched prompt on launch
        // (Location, Microphone for WebRTC calls, and Notifications on Android 13+).
        requestRequiredLaunchPermissions();

        // Ensure background call wake-ups work even when the app is closed
        ensureBackgroundCallReadiness();

        // Handle incoming native call action when the app
        // was launched from the notification.
        handleCallIntent(getIntent());
    }

    private boolean batteryPromptedThisLaunch = false;
    private boolean backgroundLocationPromptedThisLaunch = false;

    private void ensureBackgroundCallReadiness() {
        try {
            SharedPreferences setupPrefs = getSharedPreferences("belconnect_call_setup_prefs", Context.MODE_PRIVATE);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())
                        && !batteryPromptedThisLaunch) {
                    batteryPromptedThisLaunch = true;
                    runOnUiThread(() -> {
                        if (isFinishing()) return;
                        new androidx.appcompat.app.AlertDialog.Builder(this)
                            .setTitle("Allow Unrestricted Battery")
                            .setMessage("To receive incoming calls and live tracking even when BelConnect is closed, please tap Allow on the next screen to remove battery restrictions.")
                            .setPositiveButton("Allow", (d, w) -> {
                                try {
                                    Intent intent = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                                    intent.setData(android.net.Uri.parse("package:" + getPackageName()));
                                    startActivity(intent);
                                } catch (Exception ignored) {}
                            })
                            .setNegativeButton("Not Now", (d, w) -> promptBackgroundLocationIfNeeded())
                            .show();
                    });
                    return;
                }
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null && !nm.canUseFullScreenIntent()
                        && !setupPrefs.getBoolean("fullscreen_intent_prompted", false)) {
                    setupPrefs.edit().putBoolean("fullscreen_intent_prompted", true).apply();
                    runOnUiThread(() -> {
                        if (isFinishing()) return;
                        new androidx.appcompat.app.AlertDialog.Builder(this)
                            .setTitle("Allow Full-Screen Call Alerts")
                            .setMessage("Enable full-screen call alerts so incoming BelConnect calls appear even when your screen is locked or the app is closed.")
                            .setPositiveButton("Enable", (d, w) -> {
                                try {
                                    Intent intent = new Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                                    intent.setData(android.net.Uri.parse("package:" + getPackageName()));
                                    startActivity(intent);
                                } catch (Exception ignored) {}
                            })
                            .setNegativeButton("Not Now", null)
                            .show();
                    });
                    return;
                }
            }

            promptBackgroundLocationIfNeeded();
        } catch (Exception e) {
            Log.w("MainActivity", "ensureBackgroundCallReadiness error: " + e.getMessage());
        }
    }

    private void promptBackgroundLocationIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || backgroundLocationPromptedThisLaunch) {
            return;
        }
        boolean hasForegroundLocation =
                ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                        || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (!hasForegroundLocation) {
            return;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            return;
        }
        backgroundLocationPromptedThisLaunch = true;
        runOnUiThread(() -> {
            if (isFinishing()) return;
            new androidx.appcompat.app.AlertDialog.Builder(this)
                .setTitle("Allow Background Location")
                .setMessage("For live job tracking when your screen is off, please open Permissions → Location and choose 'Allow all the time'.")
                .setPositiveButton("Open Settings", (d, w) -> {
                    try {
                        Intent intent = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(android.net.Uri.parse("package:" + getPackageName()));
                        startActivity(intent);
                    } catch (Exception ignored) {}
                })
                .setNegativeButton("Not Now", null)
                .show();
        });
    }

    private void requestRequiredLaunchPermissions() {
        java.util.List<String> missingPermissions = new java.util.ArrayList<>();

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            missingPermissions.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            missingPermissions.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            missingPermissions.add(Manifest.permission.RECORD_AUDIO);
        } else {
            Log.i("MainActivity", "[CALL_TRACE] RECORD_AUDIO runtime permission already GRANTED.");
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                missingPermissions.add(Manifest.permission.POST_NOTIFICATIONS);
            }
        }

        if (!missingPermissions.isEmpty()) {
            Log.i("MainActivity", "[PERMS] Requesting launch permissions: " + missingPermissions);
            ActivityCompat.requestPermissions(
                    this,
                    missingPermissions.toArray(new String[0]),
                    100
            );
        }
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode,
            String[] permissions,
            int[] grantResults
    ) {

        super.onRequestPermissionsResult(
                requestCode,
                permissions,
                grantResults
        );

        boolean locationGrantedNow = false;
        for (int i = 0; i < permissions.length; i++) {
            boolean granted = i < grantResults.length
                    && grantResults[i] == PackageManager.PERMISSION_GRANTED;
            if (granted && (Manifest.permission.ACCESS_FINE_LOCATION.equals(permissions[i])
                    || Manifest.permission.ACCESS_COARSE_LOCATION.equals(permissions[i]))) {
                locationGrantedNow = true;
            }
            if ((requestCode == 1 || requestCode == 100)
                    && Manifest.permission.RECORD_AUDIO.equals(permissions[i])) {
                Log.i(
                        "MainActivity",
                        "[CALL_TRACE] RECORD_AUDIO onRequestPermissionsResult received: granted="
                                + granted
                );
                if (granted) {
                    BelConnectCallPlugin.notifyPermissionGranted(
                            this,
                            "microphone"
                    );
                }
            }
        }
        if (locationGrantedNow) {
            promptEnableDeviceLocationIfNeeded(this);
            promptBackgroundLocationIfNeeded();
        }
    }

    /**
     * Prompts the user with Google Play Services' 1-tap "Turn on device location" dialog
     * whenever location permission has been granted while the phone's GPS/Location is OFF.
     */
    public static void promptEnableDeviceLocationIfNeeded(android.app.Activity activity) {
        if (activity == null || activity.isFinishing()) return;
        try {
            com.google.android.gms.location.LocationRequest lr =
                    new com.google.android.gms.location.LocationRequest.Builder(
                            com.google.android.gms.location.Priority.PRIORITY_HIGH_ACCURACY,
                            5000L
                    ).build();
            com.google.android.gms.location.LocationSettingsRequest settingsRequest =
                    new com.google.android.gms.location.LocationSettingsRequest.Builder()
                            .addLocationRequest(lr)
                            .setAlwaysShow(true)
                            .build();
            com.google.android.gms.location.SettingsClient client =
                    com.google.android.gms.location.LocationServices.getSettingsClient(activity);
            client.checkLocationSettings(settingsRequest)
                    .addOnFailureListener(activity, e -> {
                        if (e instanceof com.google.android.gms.common.api.ResolvableApiException) {
                            try {
                                ((com.google.android.gms.common.api.ResolvableApiException) e)
                                        .startResolutionForResult(activity, 2001);
                            } catch (Exception ignored) {}
                        }
                    });
        } catch (Exception e) {
            Log.w("MainActivity", "[LOCATION] Could not check location settings: " + e.getMessage());
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);

        setIntent(intent);

        handleCallIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();

        BelConnectCallPlugin.isAppInForeground = true;
    }

    @Override
    public void onPause() {
        super.onPause();

        BelConnectCallPlugin.isAppInForeground = false;

        boolean shouldKeepActive = BelConnectCallService.isServiceRunning() || BelConnectLocationService.isTracking();
        if (shouldKeepActive && getBridge() != null && getBridge().getWebView() != null) {
            Log.i("MainActivity", "[CALL_TRACE] Call in progress during onPause: keeping WebView active for background audio");
            getBridge().getWebView().onResume();
            getBridge().getWebView().resumeTimers();
        }
    }

    @Override
    public void onStop() {
        super.onStop();

        boolean shouldKeepActive = BelConnectCallService.isServiceRunning() || BelConnectLocationService.isTracking();
        if (shouldKeepActive && getBridge() != null && getBridge().getWebView() != null) {
            Log.i("MainActivity", "[CALL_TRACE] Call in progress during onStop: keeping WebView active for background audio");
            getBridge().getWebView().onResume();
            getBridge().getWebView().resumeTimers();
        }
    }

    private void handleCallIntent(Intent intent) {

        if (intent != null && intent.hasExtra("action")) {

            String action =
                    intent.getStringExtra("action");

            String callId =
                    intent.getStringExtra("callId");

            String bookingId =
                    intent.getStringExtra("bookingId");

            Log.i(
                    "MainActivity",
                    "[CALL_TRACE] Step 1 & 2: Notification Accept tapped -> "
                            + "MainActivity.handleCallIntent received "
                            + "(action=" + action
                            + ", callId=" + callId
                            + ", bookingId=" + bookingId
                            + ")"
            );

            BelConnectCallPlugin.pendingAction =
                    action;

            BelConnectCallPlugin.pendingCallId =
                    callId;

            BelConnectCallPlugin.pendingBookingId =
                    bookingId;

            // Persist pending call action to SharedPreferences
            // and update the static cache.
            BelConnectCallPlugin.setPendingCallAction(
                    this,
                    action,
                    callId,
                    bookingId
            );

            // Stop native ringtone immediately because the
            // application has now opened/resumed.
            BelConnectCallPlugin.dismissCall(
                    this,
                    callId
            );

            if ("view_missed_call".equals(action)) {
                BelConnectCallPlugin.clearMissedCalls(this, null);
                BelConnectCallPlugin.dismissCall(this, callId);
            } else if ("decline".equals(action)) {
                BelConnectCallPlugin.dismissCall(this, callId);
            }

            // Start active microphone foreground service and notify server immediately
            // when Accept was pressed (so cold-start WebView boot never misses the 45s ring window).
            if ("accept".equals(action)) {
                BelConnectCallPlugin.dismissCall(this, callId);
                if (callId != null && !callId.isEmpty()) {
                    SharedPreferences terminalPrefs = getSharedPreferences("belconnect_call_terminal_prefs", Context.MODE_PRIVATE);
                    terminalPrefs.edit().putString("term_" + callId, "accepted").commit();
                    CallActionReceiver.sendCallStatusUpdate(this, callId, "accept");
                }

                if (
                        ContextCompat.checkSelfPermission(
                                this,
                                Manifest.permission.RECORD_AUDIO
                        ) == PackageManager.PERMISSION_GRANTED
                ) {

                    Log.i(
                            "MainActivity",
                            "[CALL_TRACE] Starting BelConnectCallService early "
                                    + "from handleCallIntent for accept action "
                                    + "(callId=" + callId + ")"
                    );

                    BelConnectCallService.start(
                            this,
                            callId,
                            "BelConnect Caller",
                            "Voice Call Active"
                    );
                }
            }
        }
    }
}